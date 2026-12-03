import { DataSource, In } from "typeorm";

import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import { CategoryService } from "../../category/category.service";
import { Category } from "../../category/entities/category.entity";
import { uniqueViolationField } from "../../common/utils/db.util";
import { escapeLike, slugify } from "../../common/utils/slug.util";
import { CreateProductDto } from "../dto/create-product.dto";
import { ListProductQueryDto } from "../dto/query-list-product.dto";
import { UpdateProductDto } from "../dto/update-product.dto";
import { ProductImage } from "../enities/product-image.entity";
import { ProductVariant } from "../enities/product-variant.entity";
import { Product, ProductStatus } from "../enities/product.entity";
import { ProductSort } from "../product.enum";

@Injectable()
export class ProductService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly categoryService: CategoryService,
    ) {}

    /**
     * Danh sách công khai
     * lọc theo category (cả con), tìm tên, giá, phân trang
     * @api GET /products
     */
    async getProduct(query: ListProductQueryDto) {
        return await this.dataSource.transaction(async (manager) => {
            const {
                page,
                limit,
                categorySlug,
                q,
                minPrice,
                maxPrice,
                brand,
                sort,
            } = query;

            if (
                minPrice !== undefined &&
                maxPrice !== undefined &&
                minPrice > maxPrice
            )
                throw new BadRequestException("min price <= max price");

            const categoryIds = categorySlug
                ? await this.resolveCategoryIds(categorySlug)
                : undefined;

            const qb = this.dataSource
                .getRepository(Product)
                .createQueryBuilder("p")
                .innerJoin("p.variants", "v", "v.isActive = true")
                .select("p.id", "id")
                .addSelect("MIN(v.price)", "minPrice")
                .addSelect("BOOL_OR(v.stockQuantity > 0)", "inStock")
                .addSelect("COUNT(*) OVER()", "total")
                .where("p.status = :status ", {
                    status: ProductStatus.ACTIVE,
                })
                .groupBy("p.id");

            if (categoryIds)
                qb.andWhere("p.categoryId IN (:...categoryIds)", {
                    categoryIds,
                });

            if (q)
                qb.andWhere("p.name ILIKE :q", {
                    q: `%${escapeLike(q.trim())}%`,
                });

            if (brand) qb.andWhere("LOWER(p.brand) = LOWER(:brand)", { brand });

            if (minPrice !== undefined)
                qb.andHaving("MIN(v.price) >= :minPrice", { minPrice });

            if (maxPrice !== undefined)
                qb.andHaving("MIN(v.price) <= :maxPrice", { maxPrice });

            if (sort === ProductSort.PRICE_ASC) qb.orderBy('"minPrice"', "ASC");
            else if (sort === ProductSort.PRICE_DESC)
                qb.orderBy('"minPrice"', "DESC");
            else qb.orderBy("p.createDate", "DESC");
            qb.addOrderBy("p.id", "ASC");

            const rows = await qb
                .offset((page - 1) * limit)
                .limit(limit)
                .getRawMany<{
                    id: string;
                    minPrice: string;
                    inStock: boolean;
                    total: string;
                }>();

            const total = rows.length ? Number(rows[0].total) : 0;
            const meta = {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            };
            if (!rows.length) return { items: [], meta };

            const ids = rows.map((r) => r.id);
            const [products, images] = await Promise.all([
                this.dataSource.getRepository(Product).find({
                    where: { id: In(ids) },
                    select: { id: true, name: true, slug: true, brand: true },
                }),
                this.dataSource.getRepository(ProductImage).find({
                    where: { productId: In(ids) },
                    select: { productId: true, url: true, sortOrder: true },
                    order: { sortOrder: "ASC" },
                }),
            ]);

            const byId = new Map(products.map((p) => [p.id, p]));
            const primaryImage = new Map<string, string>(); // ảnh đầu tiên theo sortOrder
            for (const img of images)
                if (!primaryImage.has(img.productId))
                    primaryImage.set(img.productId, img.url);

            const items = rows.map((r) => {
                const p = byId.get(r.id)!;
                return {
                    id: p.id,
                    name: p.name,
                    slug: p.slug,
                    brand: p.brand,
                    imageUrl: primaryImage.get(p.id) ?? null,
                    minPrice: Number(r.minPrice),
                    inStock: r.inStock,
                };
            });

            return { items, meta };
        });
    }

    //lấy product theo slug
    /**
     * KHÔNG trả createdBy / updatedBy / status ra phía công khai
     * lấy product và variant
     * @param slug slug of this product
     * @returns
     */
    async getPublicBySlug(slug: string) {
        const product = await this.dataSource.getRepository(Product).findOne({
            where: {
                slug: slug,
                status: ProductStatus.ACTIVE,
                variants: { isActive: true },
            },
            relations: { variants: true, images: true },
            order: { variants: { price: "ASC" }, images: { sortOrder: "ASC" } },
        });

        if (!product) throw new NotFoundException("Product not found");

        return {
            id: product.id,
            name: product.name,
            slug: product.slug,
            description: product.description,
            brand: product.brand,
            origin: product.origin,
            attributes: product.attributes,
            breadcrumb: await this.buildBreadcrumb(product.categoryId),
            images: product.images.map((i) => ({ id: i.id, url: i.url })),
            variants: product.variants.map((v) => ({
                id: v.id,
                sku: v.sku,
                name: v.name,
                price: v.price,
                inStock: v.stockQuantity > 0,
                availableStock: v.stockQuantity,
            })),
        };
    }

    async getProductByAdmin() {
        return this.dataSource.getRepository(Product).find({
            relations: { variants: true, images: true },
            order: { variants: { price: "ASC" }, images: { sortOrder: "ASC" } },
        });
        // chuẩn hóa lại theo dạng category cha --> con --> product
    }

    /**
     * create new product
     * @param dto CreateProductDto
     * @param userId Created user
     * @returns product + variant + image infomation
     */
    async createProduct(dto: CreateProductDto, userId: string) {
        const slug = slugify(dto.name.trim()) || dto.name.trim();
        if (!slug) throw new BadRequestException("Invalid product name");

        try {
            return await this.dataSource.transaction(async (manager) => {
                const category = await manager.getRepository(Category).exists({
                    where: { id: dto.categoryId },
                });
                if (!category)
                    throw new NotFoundException("category not found");

                const productRepository = manager.getRepository(Product);
                if (await productRepository.exists({ where: { slug } }))
                    throw new ConflictException("slug already exists");

                const product = await manager.save(
                    Product,
                    manager.create(Product, {
                        name: dto.name.trim(),
                        slug,
                        description: dto.description?.trim() || null,
                        brand: dto.brand ?? null,
                        origin: dto.origin ?? null,
                        attributes: dto.attributes ?? {},
                        categoryId: dto.categoryId,
                        status: ProductStatus.DRAFT,
                        createdBy: userId,
                    }),
                );

                await manager.insert(
                    ProductVariant,
                    dto.variants.map((v) => ({
                        productId: product.id,
                        name: v.name.trim(),
                        sku: v.sku,
                        price: v.price,
                        stockQuantity: v.stockQuantity ?? 0,
                        isActive: v.isActive ?? true,
                    })),
                );

                if (dto.images?.length) {
                    await manager.insert(
                        ProductImage,
                        dto.images.map((img, index) => ({
                            productId: product.id,
                            url: img.url,
                            sortOrder: index,
                        })),
                    );
                }

                return manager.findOneOrFail(Product, {
                    where: { id: product.id },
                    relations: { variants: true, images: true },
                    order: { images: { sortOrder: "ASC" } },
                });
            });
        } catch (error) {
            const field = uniqueViolationField(error);
            if (field)
                throw new ConflictException(
                    `${field.toUpperCase()} already exists`,
                );
            throw error;
        }
    }

    /**
     * update product infomation
     * @param dto Update product Dto
     * @param id product id
     * @param userId user who adjust
     * @returns product new infomation
     */
    async updateProductDetails(
        dto: UpdateProductDto,
        id: string,
        userId: string,
    ) {
        return this.dataSource.transaction(async (manager) => {
            let product = await manager.findOne(Product, {
                where: { id: id },
                lock: { mode: "pessimistic_write" },
            });
            if (!product) throw new NotFoundException("Product not found");

            if (dto.name !== undefined) {
                if (!slugify(dto.name))
                    throw new BadRequestException("Invalid product name");
                product.name = dto.name;
            }

            if (dto.description !== undefined)
                product.description = dto.description;
            if (dto.brand !== undefined) product.brand = dto.brand;
            if (dto.origin !== undefined) product.origin = dto.origin;
            if (dto.attributes !== undefined)
                product.attributes = dto.attributes;

            if (
                dto.categoryId !== undefined &&
                dto.categoryId !== product.categoryId
            ) {
                const category = await manager.exists(Category, {
                    where: { id: dto.categoryId },
                });

                if (!category)
                    throw new NotFoundException("Category not found");
                product.categoryId = dto.categoryId;
            }

            if (dto.status !== undefined && dto.status !== product.status) {
                const hasActiveVariant = await manager.exists(ProductVariant, {
                    where: { productId: product.id, isActive: true },
                });

                if (!hasActiveVariant)
                    throw new ConflictException(
                        "Product needs at least one active variant to be active",
                    );

                product.status = dto.status;
            }

            product.updatedBy = userId;

            return await manager.save(product);
        });
    }

    private async resolveCategoryIds(slug: string): Promise<string[]> {
        const rows = await this.dataSource
            .getRepository(Category)
            .find({ select: { id: true, slug: true, parentId: true } });

        const root = rows.find((c) => c.slug === slug);
        if (!root) throw new NotFoundException("category not found ");

        const childrenOf = new Map<string, string[]>();
        for (const c of rows)
            if (c.parentId)
                childrenOf.set(c.parentId, [
                    ...(childrenOf.get(c.parentId) ?? []),
                    c.id,
                ]);

        const ids = [root.id];

        for (let i = 0; i < ids.length; i++)
            ids.push(...(childrenOf.get(ids[i]) ?? []));
        return ids;
    }

    private async buildBreadcrumb(categoryId: string) {
        const rows = await this.dataSource.getRepository(Category).find({
            select: { id: true, name: true, slug: true, parentId: true },
        });

        const byIds = new Map(rows.map((c) => [c.id, c]));

        const trail: { name: string; slug: string }[] = [];

        for (
            let c = byIds.get(categoryId);
            c;
            c = c.parentId ? byIds.get(c.parentId) : undefined
        )
            trail.unshift({ name: c.name, slug: c.slug });
        return trail;
    }
}
